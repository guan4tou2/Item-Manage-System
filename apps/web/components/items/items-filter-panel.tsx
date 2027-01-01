'use client'

import { ChevronDown } from 'lucide-react'
import { useId } from 'react'
import { useTranslations } from 'next-intl'

import { LocationSelect } from '@/components/locations/location-select'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { ItemFilters } from '@/lib/api/items'
import { useCategories } from '@/lib/hooks/use-categories'
import { useGroups } from '@/lib/hooks/use-groups'
import { useLocations } from '@/lib/hooks/use-locations'
import { useTags } from '@/lib/hooks/use-tags'
import { hasStructuredFilters } from '@/lib/items/filters'
import { cn } from '@/lib/utils'

interface Props {
  id: string
  filters: ItemFilters
  onChange: (next: ItemFilters) => void
  /** 手機與平板：由搜尋列旁的「篩選」按鈕展開。桌面一律顯示成一列。 */
  expanded: boolean
  /** 目前網址的條件可以記住，或已有記住的條件可以清除。 */
  remember?: { canSave: boolean; canForget: boolean; onSave: () => void; onForget: () => void }
}

/** 分類、位置、標籤與顯示範圍的已選數量（顯示在「篩選」按鈕上）。 */
export function countItemFilters(filters: ItemFilters): number {
  return (
    Number(filters.categoryId != null) +
    Number(filters.locationId != null) +
    (filters.tagIds?.length ?? 0) +
    Number(filters.householdId != null || (filters.ownerScope != null && filters.ownerScope !== 'visible'))
  )
}

/**
 * 物品清單的篩選列。桌面是搜尋框下方的一列控制項；手機與平板收在「篩選」按鈕後面。
 * 標籤是一個選單（一個 Tab 停駐點），不再把每個標籤排成一顆按鈕。
 */
export function ItemsFilterPanel({ id, filters, onChange, expanded, remember }: Props) {
  const t = useTranslations()
  const fieldId = useId()
  const cats = useCategories()
  const locs = useLocations()
  const tags = useTags()
  const groups = useGroups()

  const flatCats: Array<{ id: number; label: string }> = []
  const walk = (nodes: typeof cats.data, depth = 0) => {
    if (!nodes) return
    for (const n of nodes) {
      flatCats.push({ id: n.id, label: `${'— '.repeat(depth)}${n.name}` })
      walk(n.children ?? [], depth + 1)
    }
  }
  walk(cats.data)

  const selectedTags = filters.tagIds ?? []
  const scope = filters.householdId ?? filters.ownerScope ?? 'visible'
  // 沒有加入任何家庭群組的人只有一種範圍，不顯示這個選單
  const showScope = Boolean(groups.data?.length) || scope !== 'visible'
  const changeScope = (value: string) => {
    const householdId = groups.data?.find((group) => group.id === value)?.id
    const ownerScope = householdId ? 'household' : (value as ItemFilters['ownerScope'])
    onChange({ ...filters, householdId, ownerScope, page: 1 })
  }
  const canClear = hasStructuredFilters(filters) || filters.sort != null || scope !== 'visible'

  return (
    <div
      id={id}
      role="group"
      aria-label={t('items.list.showFilters')}
      className={cn(
        'grid min-w-0 gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end lg:gap-x-4',
        expanded ? 'grid' : 'hidden lg:flex',
      )}
    >
      <div className="min-w-0 space-y-1 lg:w-44">
        <Label htmlFor={`${fieldId}-category`} className="block">{t('items.form.category')}</Label>
        <Select
          value={filters.categoryId?.toString() ?? 'all'}
          onValueChange={(v) =>
            onChange({ ...filters, categoryId: v === 'all' ? undefined : Number(v), page: 1 })
          }
        >
          <SelectTrigger id={`${fieldId}-category`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('interface.allCategories')}</SelectItem>
            {flatCats.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="min-w-0 space-y-1" role="group" aria-labelledby={`${fieldId}-location`}>
        <p id={`${fieldId}-location`} className="text-sm font-medium leading-none">
          {t('items.form.location')}
        </p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <LocationSelect
            noneText={t('interface.allLocations')}
            value={filters.locationId ?? null}
            onChange={(next) => onChange({ ...filters, locationId: next ?? undefined, page: 1 })}
            nodes={locs.data ?? []}
            label={t('items.form.location')}
            testId="filter-location-select"
          />
          {filters.locationId != null ? (
            <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-9">
              <Checkbox
                checked={filters.locationScope === 'exact'}
                onCheckedChange={(checked) =>
                  onChange({
                    ...filters,
                    locationScope: checked === true ? 'exact' : undefined,
                    page: 1,
                  })
                }
              />
              {t('items.filter.onlyThisLevel')}
            </label>
          ) : null}
        </div>
      </div>

      {tags.data?.length ? (
        <div className="min-w-0 space-y-1 lg:w-40">
          <p id={`${fieldId}-tags`} className="text-sm font-medium leading-none">
            {t('items.form.tags')}
          </p>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                aria-labelledby={`${fieldId}-tags ${fieldId}-tags-value`}
                className="w-full justify-between px-3 font-normal"
              >
                <span id={`${fieldId}-tags-value`} className="truncate">
                  {selectedTags.length > 0
                    ? t('items.filter.tagsSelected', { count: selectedTags.length })
                    : t('items.filter.allTags')}
                </span>
                <ChevronDown aria-hidden="true" className="opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="max-h-72 w-64 overflow-y-auto p-1">
              <ul role="list" aria-labelledby={`${fieldId}-tags`}>
                {tags.data.map((tag) => {
                  const on = selectedTags.includes(tag.id)
                  return (
                    <li key={tag.id}>
                      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 text-sm [overflow-wrap:anywhere] hover:bg-accent lg:min-h-9">
                        <Checkbox
                          checked={on}
                          onCheckedChange={(checked) => {
                            const next = checked === true
                              ? [...selectedTags, tag.id]
                              : selectedTags.filter((tagId) => tagId !== tag.id)
                            onChange({ ...filters, tagIds: next.length ? next : undefined, page: 1 })
                          }}
                        />
                        {tag.name}
                      </label>
                    </li>
                  )
                })}
              </ul>
            </PopoverContent>
          </Popover>
        </div>
      ) : null}

      {showScope ? (
        <div className="min-w-0 space-y-1 lg:w-44">
          <Label htmlFor="item-list-scope" className="block">{t('household.scope')}</Label>
          <Select value={scope} onValueChange={changeScope}>
            <SelectTrigger id="item-list-scope">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="visible">{t('household.all')}</SelectItem>
              <SelectItem value="private">{t('household.private')}</SelectItem>
              <SelectItem value="household">{t('household.family')}</SelectItem>
              {scope === 'mine' && <SelectItem value="mine">{t('household.mine')}</SelectItem>}
              {filters.householdId && !groups.data?.some((group) => group.id === filters.householdId) ? (
                <SelectItem value={filters.householdId} disabled>
                  {t('household.family')}
                </SelectItem>
              ) : null}
              {groups.data?.map((group) => (
                <SelectItem key={group.id} value={group.id}>
                  {group.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {canClear || remember?.canSave || remember?.canForget ? (
        <div className="flex flex-wrap items-center gap-1 sm:col-span-2">
          {canClear ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange({ q: filters.q, page: 1 })}
            >
              {t('items.list.clearFilters')}
            </Button>
          ) : null}
          {remember?.canSave ? (
            <Button type="button" variant="ghost" size="sm" onClick={remember.onSave}>
              {t('living.keepFilters')}
            </Button>
          ) : null}
          {remember?.canForget ? (
            <Button type="button" variant="ghost" size="sm" onClick={remember.onForget}>
              {t('living.forgetFilters')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
