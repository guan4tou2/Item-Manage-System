"use client"
import { useId, useRef, useState } from "react"
import { useTranslations } from "next-intl"

import { AuthImage } from "@/components/common/auth-image"
import { Button } from "@/components/ui/button"
import { uploadImage } from "@/lib/api/images"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"

const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/gif"]

interface Props {
  disabled?: boolean
  imageId: string | null
  onChange: (imageId: string | null) => void
  /** 相片的用途（「物品照片」），作為選檔輸入的名稱。 */
  label: string
}

export function ImageUpload({ imageId, onChange, disabled = false, label }: Props) {
  const t = useTranslations()
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const inputRef = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const onFile = async (file: File | undefined) => {
    if (!file || disabled) return
    setError("")
    // 先在瀏覽器擋掉伺服器不收的格式，省一次上傳
    if (file.type && !ACCEPTED.includes(file.type)) {
      setError(t("items.form.imageTypeInvalid"))
      return
    }
    setBusy(true)
    try {
      const meta = await uploadImage(file, token)
      onChange(meta.id)
    } catch (uploadError) {
      setError(describe(uploadError, t("items.form.imageUploadFailed")))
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
          aria-describedby={error ? errorId : undefined}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? t("items.form.uploading") : t(imageId ? "items.form.replaceImage" : "items.form.uploadImage")}
        </Button>
        {imageId ? (
          <Button type="button" variant="ghost" onClick={() => onChange(null)}>
            {t("items.form.removeImage")}
          </Button>
        ) : null}
      </div>
      {error ? <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p> : null}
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
