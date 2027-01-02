"use client"

import { X } from "lucide-react"
import { useId, useState, type KeyboardEvent } from "react"
import { useTranslations } from "next-intl"

import { Input } from "@/components/ui/input"

interface Props {
  value: string[]
  onChange: (next: string[]) => void
  suggestions?: string[]
  /** 輸入框的 id，讓外面的 `<Label htmlFor>` 對得上。 */
  id?: string
}

export function TagMultiSelect({ value, onChange, suggestions = [], id }: Props) {
  const t = useTranslations()
  const [draft, setDraft] = useState("")
  const listId = useId()
  const hintId = useId()

  const commit = () => {
    // 逗號（半形或全形）與頓號也能一次加入多個
    const names = draft.split(/[,，、]/).map((name) => name.trim().toLowerCase()).filter(Boolean)
    setDraft("")
    const added = names.filter((name, index) => !value.includes(name) && names.indexOf(name) === index)
    if (added.length > 0) onChange([...value, ...added])
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // 注音、倉頡選字時的 Enter 只確定選字
    if (e.nativeEvent.isComposing) return
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault()
      commit()
    } else if (e.key === "Backspace" && draft === "" && value.length > 0) {
      onChange(value.slice(0, -1))
    }
  }

  const remove = (name: string) => onChange(value.filter((v) => v !== name))

  return (
    <div className="space-y-1">
      {value.length > 0 ? (
        <ul role="list" className="flex flex-wrap gap-x-1 gap-y-2 pb-1">
          {value.map((name) => (
            <li
              key={name}
              className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary py-1 pl-2.5 pr-1 text-sm text-secondary-foreground"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
              <button
                type="button"
                onClick={() => remove(name)}
                aria-label={t("items.form.removeTag", { name })}
                className="hit-area grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground [--hit-x:6px] [--hit-y:10px] hover:bg-background hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={commit}
        enterKeyHint="done"
        aria-describedby={hintId}
        list={listId}
      />
      <p id={hintId} className="text-xs text-muted-foreground">{t("items.form.tagsPlaceholder")}</p>
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.filter((s) => !value.includes(s)).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </div>
  )
}
