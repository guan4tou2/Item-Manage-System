"use client"
import { useId, useRef, useState } from "react"
import { useTranslations } from "next-intl"

import { AuthImage } from "@/components/common/auth-image"
import { Button } from "@/components/ui/button"
import { uploadImage } from "@/lib/api/images"
import { useUploadErrorMessage } from "@/lib/api/use-upload-error"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"

const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/gif"]
/** 伺服器的上限（超過回 413）。 */
const MAX_BYTES = 10 * 1024 * 1024
/** 超過這個大小就先在裝置上縮小：手機相機的照片常常 5–12 MB。 */
const SHRINK_ABOVE_BYTES = 1.5 * 1024 * 1024
const MAX_EDGE = 2000

/**
 * 在瀏覽器把大照片縮到長邊 2000px 的 JPEG（RO-06）。
 * 做不到（舊瀏覽器、解不開的檔案）就原檔送出，由大小檢查把關。
 */
async function shrinkImage(file: File): Promise<File> {
  if (file.size <= SHRINK_ABOVE_BYTES || file.type === "image/gif") return file
  if (typeof createImageBitmap !== "function") return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext("2d")
    if (!context) return file
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" })
  } catch {
    return file
  }
}

interface Props {
  disabled?: boolean
  imageId: string | null
  onChange: (imageId: string | null) => void
  /** 相片的用途（「物品照片」），作為選檔輸入的名稱。 */
  label: string
  /** 上傳中／失敗時通知表單：上傳中不能送出，失敗時不能照樣回報成功。 */
  onStateChange?: (state: "idle" | "busy" | "failed") => void
}

export function ImageUpload({ imageId, onChange, disabled = false, label, onStateChange }: Props) {
  const t = useTranslations()
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const uploadError = useUploadErrorMessage()
  const inputRef = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const hintId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const fail = (message: string) => {
    setError(message)
    onStateChange?.("failed")
  }
  const dismiss = () => {
    setError("")
    onStateChange?.("idle")
  }

  const onFile = async (picked: File | undefined) => {
    if (!picked || disabled) return
    setError("")
    // 先在瀏覽器擋掉伺服器不收的格式（PDF、HEIC…），省一次上傳，也才有訊息可看
    if (!ACCEPTED.includes(picked.type)) {
      fail(t("items.form.imageTypeInvalid"))
      if (inputRef.current) inputRef.current.value = ""
      return
    }
    setBusy(true)
    onStateChange?.("busy")
    try {
      const file = await shrinkImage(picked)
      if (file.size > MAX_BYTES) {
        fail(t("items.form.imageTooLarge"))
        return
      }
      const meta = await uploadImage(file, token)
      onChange(meta.id)
      onStateChange?.("idle")
    } catch (error) {
      // 伺服器說的上限與可接受格式優先（RO-06）；其他原因用一般的錯誤說明
      fail(uploadError(error) ?? describe(error, t("items.form.imageUploadFailed")))
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ""
    }
  }

  return (
    <div className="space-y-2">
      {imageId ? (
        <AuthImage
          imageId={imageId}
          alt=""
          className="size-32 rounded-sm border object-cover"
          placeholder={<div className="size-32 animate-pulse rounded-sm border bg-muted" />}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || disabled}
          aria-busy={busy || undefined}
          aria-describedby={error ? `${errorId} ${hintId}` : hintId}
          onClick={() => inputRef.current?.click()}
        >
          {t(imageId ? "items.form.replaceImage" : "items.form.uploadImage")}
        </Button>
        {imageId ? (
          <Button type="button" variant="ghost" onClick={() => { dismiss(); onChange(null) }}>
            {t("items.form.removeImage")}
          </Button>
        ) : null}
      </div>
      <p id={hintId} role={busy ? "status" : undefined} className="text-xs text-muted-foreground">
        {busy ? t("items.form.uploading") : t("items.form.imageLimit")}
      </p>
      {error ? (
        <p id={errorId} role="alert" className="flex flex-wrap items-center gap-x-3 text-sm text-destructive">
          {error}
          {/* 失敗之後要嘛重選、要嘛明確說不附，表單才會讓你存 */}
          <Button type="button" variant="link" className="min-h-11 px-0" onClick={dismiss}>
            {t(imageId ? "items.form.imageKeepCurrent" : "items.form.imageSkip")}
          </Button>
        </p>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        aria-label={label}
        tabIndex={-1}
        disabled={disabled}
        accept={ACCEPTED.join(",")}
        className="sr-only"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
    </div>
  )
}
