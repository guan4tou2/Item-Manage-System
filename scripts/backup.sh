#!/bin/sh
# IMS 線上備份：由 Compose 的 `backup` 服務（postgres:16-alpine）執行，不需要 Docker socket。
#
#   backup.sh loop            常駐：每日 BACKUP_TIME（Asia/Taipei）備份一次，啟動時補做錯過的
#   backup.sh once            立即備份一次
#   backup.sh verify [名稱]   驗證一份備份（預設最新一份）
#   backup.sh list            列出現有備份
#
# 輸出與 scripts/service_backup.py 相同（format ims-service-backup-v1），可直接用
# `service_backup.py verify`／`restore` 處理：
#   ims-YYYYMMDDTHHMMSSZ/{database.dump,media.tar.gz,settings.env,manifest.json}
#
# 與 service_backup.py backup 的差別：這裡不停服務（線上備份）。資料庫是 pg_dump 的一致快照，
# 圖片在其後打包；兩者之間若有人刪除圖片，該備份會少那張圖。升級前請另做停機的完整備份。
#
# 只用 POSIX sh 與 busybox 工具；本檔以 bind mount 進容器，行尾必須是 LF（見 .gitattributes）。
set -eu
umask 077

BACKUP_ROOT=${BACKUP_ROOT:-/backups}
MEDIA_ROOT=${MEDIA_ROOT:-/media}
ENV_SOURCE=${ENV_SOURCE:-/run/ims/settings.env}
BACKUP_ENABLED=${BACKUP_ENABLED:-true}
BACKUP_TIME=${BACKUP_TIME:-03:00}
BACKUP_RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-14}
BACKUP_INCLUDE_ENV=${BACKUP_INCLUDE_ENV:-true}
BACKUP_CHOWN=${BACKUP_CHOWN:-}
BACKUP_SOURCE_PROJECT=${BACKUP_SOURCE_PROJECT:-ims-v2}
# 台灣沒有日光節約時間；以固定 UTC+8 計算，不依賴 image 內是否有 tzdata。
TAIPEI_OFFSET=28800
RETRY_SECONDS=1800

log() {
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

fail() {
    log "錯誤：$*" >&2
    exit 1
}

# 可被 SIGTERM 立即中斷的 sleep（前景 sleep 會讓 trap 等到睡醒才執行）
nap() {
    sleep "$1" &
    wait $!
}

iso_now() {
    date -u +%Y-%m-%dT%H:%M:%S+00:00
}

# $1 字典序小於 $2
before() {
    [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort | head -n 1)" = "$1" ]
}

is_backup_name() {
    case "$1" in
        ims-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z) return 0 ;;
        *) return 1 ;;
    esac
}

# 列出完整的備份資料夾名稱（舊到新）；$1=online 時只列本腳本產生的
list_backups() {
    for dir in "$BACKUP_ROOT"/ims-*; do
        [ -f "$dir/manifest.json" ] || continue
        name=${dir##*/}
        is_backup_name "$name" || continue
        if [ "${1:-all}" = online ] && ! grep -q '"mode": "online"' "$dir/manifest.json"; then
            continue
        fi
        printf '%s\n' "$name"
    done | sort
}

validate_config() {
    case "$BACKUP_TIME" in
        [0-1][0-9]:[0-5][0-9] | 2[0-3]:[0-5][0-9]) ;;
        *) fail "BACKUP_TIME 必須是 HH:MM（Asia/Taipei），目前為 '$BACKUP_TIME'" ;;
    esac
    case "$BACKUP_RETENTION_DAYS" in
        '' | *[!0-9]*) fail "BACKUP_RETENTION_DAYS 必須是非負整數，目前為 '$BACKUP_RETENTION_DAYS'" ;;
    esac
    [ -d "$BACKUP_ROOT" ] || fail "備份目錄 $BACKUP_ROOT 不存在（檢查 BACKUP_DIR 的掛載）"
}

# 在媒體卷留下時間戳，設定頁「系統健康」會顯示；只寫時間，不含備份內容或路徑。
write_status() {
    kind=$1
    created=$2
    status_dir="$MEDIA_ROOT/.ims-status"
    (
        umask 022
        mkdir -p "$status_dir" &&
            tmp=$(mktemp "$status_dir/receipt.XXXXXX") &&
            printf '{"at": "%s", "created_at": %s, "restored": false}' "$(iso_now)" "$created" > "$tmp" &&
            chmod 644 "$tmp" &&
            mv "$tmp" "$status_dir/$kind.json"
    ) || log "警告：無法更新備份狀態（$kind）"
}

sha256_of() {
    sha256sum "$1" | cut -d ' ' -f 1
}

# 檢查 manifest 列出的每個檔案的 SHA-256，並確認 dump 與壓縮檔讀得出來
verify_dir() {
    dir=$1
    manifest="$dir/manifest.json"
    [ -f "$manifest" ] || { log "缺少 manifest.json：$dir"; return 1; }
    grep -q '"format": "ims-service-backup-v1"' "$manifest" || { log "不支援的備份格式：$dir"; return 1; }
    for file in database.dump media.tar.gz; do
        grep -q "\"$file\": \"" "$manifest" || { log "manifest 缺少 $file"; return 1; }
    done
    for file in database.dump media.tar.gz settings.env; do
        expected=$(sed -n "s/^ *\"$file\": \"\([0-9a-f]\{64\}\)\",\{0,1\}\$/\1/p" "$manifest")
        if [ -z "$expected" ]; then
            [ ! -e "$dir/$file" ] || { log "manifest 未列出 $file"; return 1; }
            continue
        fi
        [ -f "$dir/$file" ] || { log "缺少檔案 $file"; return 1; }
        [ "$(sha256_of "$dir/$file")" = "$expected" ] || { log "校驗碼不符：$file"; return 1; }
    done
    pg_restore --list "$dir/database.dump" > /dev/null || { log "database.dump 無法讀取"; return 1; }
    tar -tzf "$dir/media.tar.gz" > /dev/null || { log "media.tar.gz 無法讀取"; return 1; }
}

write_manifest() {
    dir=$1
    created=$2
    shift 2
    {
        printf '{\n  "format": "ims-service-backup-v1",\n  "created_at": "%s",\n' "$created"
        printf '  "source_project": "%s",\n  "mode": "online",\n  "sha256": {\n' "$BACKUP_SOURCE_PROJECT"
        first=1
        for file in "$@"; do
            [ "$first" = 1 ] || printf ',\n'
            first=0
            printf '    "%s": "%s"' "$file" "$(sha256_of "$dir/$file")"
        done
        printf '\n  }\n}\n'
    } > "$dir/manifest.json"
}

# 只刪本腳本產生、早於保留天數的備份；一定保留最新一份。
prune() {
    [ "$BACKUP_RETENTION_DAYS" -gt 0 ] || return 0
    cutoff=$(date -u -d "@$(($(date -u +%s) - BACKUP_RETENTION_DAYS * 86400))" +ims-%Y%m%dT%H%M%SZ)
    newest=$(list_backups online | tail -n 1)
    list_backups online | while read -r name; do
        [ "$name" != "$newest" ] || continue
        if before "$name" "$cutoff"; then
            rm -rf "${BACKUP_ROOT:?}/$name"
            log "已刪除超過 $BACKUP_RETENTION_DAYS 天的備份 $name"
        fi
    done
}

table_count() {
    psql -X -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
}

# 產生一份備份到 $1（尚未改名的暫存資料夾）。每一步都明確檢查：本函式會在 if 條件中被呼叫，
# 該情境下 set -e 不生效。
make_backup() {
    dir=$1
    created=$2
    pg_dump -Fc --file "$dir/database.dump" || return 1
    tar -czf "$dir/media.tar.gz" -C "$MEDIA_ROOT" . || return 1
    set -- database.dump media.tar.gz
    if [ "$BACKUP_INCLUDE_ENV" = true ] && [ -f "$ENV_SOURCE" ]; then
        cp "$ENV_SOURCE" "$dir/settings.env" || return 1
        set -- "$@" settings.env
    fi
    write_manifest "$dir" "$created" "$@" || return 1
    verify_dir "$dir"
}

backup_once() {
    stamp=$(date -u +%Y%m%dT%H%M%SZ)
    created=$(iso_now)
    final="$BACKUP_ROOT/ims-$stamp"
    work="$BACKUP_ROOT/.partial-ims-$stamp"
    [ ! -e "$final" ] || { log "備份 ims-$stamp 已存在"; return 1; }
    rm -rf "$work"
    mkdir -p "$work"
    log "開始備份 ims-$stamp"
    if make_backup "$work" "$created" && mv "$work" "$final"; then
        [ -z "$BACKUP_CHOWN" ] || chown -R "$BACKUP_CHOWN" "$final"
        write_status verified "\"$created\""
        log "備份完成 ims-$stamp（$(du -sh "$final" | cut -f 1)）"
        prune
    else
        rm -rf "$work"
        write_status failed null
        log "備份失敗 ims-$stamp"
        return 1
    fi
}

# 不晚於現在的最近一個 BACKUP_TIME（Asia/Taipei），以備份資料夾的命名格式表示
current_slot() {
    now=$(date -u +%s)
    local_day=$(date -u -d "@$((now + TAIPEI_OFFSET))" +%Y-%m-%d)
    slot=$(($(date -u -d "$local_day $BACKUP_TIME:00" +%s) - TAIPEI_OFFSET))
    [ "$slot" -le "$now" ] || slot=$((slot - 86400))
    date -u -d "@$slot" +ims-%Y%m%dT%H%M%SZ
}

loop() {
    if [ "$BACKUP_ENABLED" != true ]; then
        log "BACKUP_ENABLED=$BACKUP_ENABLED：自動備份停用，容器待命"
        while :; do nap 3600; done
    fi
    log "自動備份啟動：每日 $BACKUP_TIME（Asia/Taipei），保留 $BACKUP_RETENTION_DAYS 天"
    rm -rf "$BACKUP_ROOT"/.partial-ims-*
    retry_at=0
    waiting=0
    while :; do
        newest=$(list_backups online | tail -n 1)
        if [ -z "$newest" ] || before "$newest" "$(current_slot)"; then
            now=$(date -u +%s)
            if [ "$now" -ge "$retry_at" ]; then
                if [ "$(table_count 2> /dev/null || echo 0)" = 0 ]; then
                    # 首次啟動：API 尚未完成 migration，空資料庫不值得備份
                    [ "$waiting" = 1 ] || log "資料庫尚無資料表，等 API 完成 migration 後再備份"
                    waiting=1
                elif backup_once; then
                    waiting=0
                else
                    retry_at=$((now + RETRY_SECONDS))
                    log "將於 $((RETRY_SECONDS / 60)) 分鐘後重試"
                fi
            fi
        fi
        nap 60
    done
}

main() {
    action=${1:-loop}
    validate_config
    case "$action" in
        loop) loop ;;
        once) backup_once ;;
        verify)
            name=${2:-$(list_backups | tail -n 1)}
            [ -n "$name" ] || fail "沒有可驗證的備份"
            is_backup_name "$name" || fail "備份名稱格式不符：$name"
            verify_dir "$BACKUP_ROOT/$name" || fail "備份 $name 驗證失敗"
            log "備份 $name 驗證通過"
            ;;
        list) list_backups ;;
        *) fail "用法：backup.sh loop|once|verify [名稱]|list" ;;
    esac
}

# 讓 docker stop 立即結束（PID 1 預設忽略 SIGTERM）
trap 'exit 0' TERM INT
main "$@"
