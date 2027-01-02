"use client"
import { Star } from "lucide-react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useToggleFavorite } from "@/lib/hooks/use-favorite"

interface Props {
  itemId: string
  isFavorite: boolean
}

export function FavoriteButton({ itemId, isFavorite }: Props) {
  const t = useTranslations()
  const toggle = useToggleFavorite()
  return (
    <Button
      size="icon"
      variant="ghost"
      aria-label={isFavorite ? t("items.detail.removeFavorite") : t("items.detail.addFavorite")}
      aria-pressed={isFavorite}
      onClick={() => toggle.mutate(itemId)}
      disabled={toggle.isPending}
    >
      <Star aria-hidden="true" className={cn("size-5", isFavorite ? "fill-warning text-warning" : "text-muted-foreground")} />
    </Button>
  )
}
