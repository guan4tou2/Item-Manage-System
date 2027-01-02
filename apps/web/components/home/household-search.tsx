'use client'
import type { components } from '@ims/api-types'
import { useQuery } from '@tanstack/react-query'
import { Mic, Search } from 'lucide-react'
import type { Route } from 'next'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations, useLocale, useFormatter } from 'next-intl'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AuthImage } from '@/components/common/auth-image'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/api/client'
import { useAccessToken } from '@/lib/auth/use-auth'
import { parseCommand } from '@/lib/household-command'
import { QuickRecord } from './quick-record'

type Hit = components['schemas']['Result']
type Recognizer = {
  lang: string
  start(): void
  abort(): void
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onstart: () => void
  onerror: () => void
  onend: () => void
}
type Speech = new () => Recognizer

type SpeechWindow = Window & { SpeechRecognition?: Speech; webkitSpeechRecognition?: Speech }
type PolicyDocument = Document & {
  permissionsPolicy?: { allowsFeature: (name: string) => boolean }
  featurePolicy?: { allowsFeature: (name: string) => boolean }
}

/**
 * 語音輸入真的能用才顯示按鈕：瀏覽器要支援語音辨識，站台的 Permissions-Policy 也要允許麥克風。
 * 正式站送出 `microphone=()` 時按鈕不會出現，不會再有按了只顯示「正在聆聽」卻永遠沒反應的情況。
 */
export function voiceAvailable() {
  const browser = window as SpeechWindow
  if (!(browser.SpeechRecognition ?? browser.webkitSpeechRecognition)) return false
  const policy = (document as PolicyDocument).permissionsPolicy ?? (document as PolicyDocument).featurePolicy
  try {
    return policy ? policy.allowsFeature('microphone') : true
  } catch {
    return false
  }
}
const never = () => () => {}

function path(hit: Hit) {
  switch (hit.kind) {
    case 'place':
      return '/items?location=' + hit.id
    case 'list':
      return '/lists/' + hit.id
    case 'warehouse':
      return '/home?tab=organize&warehouse=' + hit.id
    case 'item':
      return '/items/' + hit.id
    default:
      return '/collaboration/groups/' + hit.id
  }
}

export function HouseholdSearch() {
  const t = useTranslations()
  const locale = useLocale()
  const fmt = useFormatter()
  const token = useAccessToken()
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [raw, setRaw] = useState('')
  const [debounced, setDebounced] = useState('')
  const [chosen, choose] = useState('')
  const [speech, setSpeech] = useState<'idle' | 'listen' | 'voiceNo'>('idle')
  const active = useRef<Recognizer | null>(null)
  const { term, initial } = parseCommand(raw)
  useEffect(() => {
    const wait = setTimeout(() => setDebounced(term), 230)
    return () => clearTimeout(wait)
  }, [term])
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )
  const results = useQuery<Hit[]>({
    queryKey: ['living', 'search', debounced],
    enabled: !!token && !!debounced && term === debounced,
    queryFn: async () =>
      (
        await apiFetch('/living/search?q=' + encodeURIComponent(debounced), { accessToken: token })
      ).json(),
  })
  const url = `/items?q=${encodeURIComponent(term)}` as const
  function change(text: string) {
    choose('')
    setRaw(text.slice(0, 200))
  }
  function closeResults() {
    change('')
    input.current?.focus()
  }
  const voice = useSyncExternalStore(never, voiceAvailable, () => false)
  function listen() {
    const browser = window as SpeechWindow
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
    if (!Speech) {
      setSpeech('voiceNo')
      return
    }
    try {
      const r = new Speech()
      active.current = r
      r.lang = locale
      r.onresult = (e) => change(e.results[0]?.[0]?.transcript ?? '')
      r.onerror = () => setSpeech('voiceNo')
      r.onend = () => {
        active.current = null
        setSpeech((s) => (s === 'listen' ? 'idle' : s))
      }
      // 麥克風真的開始收音才說「正在聆聽」。
      r.onstart = () => setSpeech('listen')
      setSpeech('idle')
      r.start()
    } catch {
      setSpeech('voiceNo')
    }
  }
  return (
    <div className="space-y-2 min-w-0 flex-1">
      <form method="post"
        role="search"
        className="flex min-h-12 items-center rounded-lg border border-input bg-background p-0.5 transition-colors duration-150 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25 motion-reduce:transition-none"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && raw) {
            e.preventDefault()
            closeResults()
          }
        }}
        onSubmit={(e) => {
          e.preventDefault()
          const candidates = results.data?.filter((hit) => hit.kind === 'item')
          if (initial && term === debounced && candidates?.length === 1 && candidates[0])
            choose(candidates[0].id)
          else router.push(url)
        }}
      >
        <Input
          type="search"
          ref={input}
          className="min-w-0 flex-1 border-0 bg-transparent px-3 text-base focus-visible:ring-0 focus-visible:ring-offset-0 md:text-base"
          maxLength={200}
          name="q"
          value={raw}
          onChange={(e) => change(e.target.value)}
          aria-label={t('home.search')}
          placeholder={t('living.searchShort')}
          title={t('living.search')}
        />
        {voice && (
          <Button
            type="button"
            aria-label={t('living.voice')}
            variant="ghost"
            size="icon"
            className="shrink-0 text-muted-foreground"
            disabled={speech === 'listen'}
            onClick={listen}
          >
            <Mic />
          </Button>
        )}
        <Button
          type="submit"
          variant="ghost"
          className="shrink-0 text-primary hover:text-primary [&_svg]:size-5"
          size="icon"
          aria-label={t('home.openItems')}
        >
          <Search />
        </Button>
      </form>
      {speech !== 'idle' && (
        <p role="status" className="text-sm">
          {t('living.' + speech)}
        </p>
      )}
      {chosen ? (
        <QuickRecord key={chosen} id={chosen} initial={initial} close={closeResults} />
      ) : (
        term && (
          <div className="space-y-1 rounded-lg border bg-card px-3 py-1 text-sm [overflow-wrap:anywhere]">
            <div className="flex items-center justify-between gap-2">
              <strong>
                {initial
                  ? t('living.' + initial.reason) +
                    ' × ' +
                    initial.amount +
                    ' · ' +
                    t('living.noItem')
                  : t('living.results')}
              </strong>
              <Button variant="ghost" onClick={closeResults}>
                {t('living.close')}
              </Button>
            </div>
            {debounced !== term || results.isLoading ? (
              <p
                role="status"
                className="flex min-h-20 items-center border-y text-muted-foreground"
              >
                {t('home.loading')}
              </p>
            ) : results.isError ? (
              <div className="flex min-h-20 flex-wrap items-center justify-between gap-2 border-y">
                <p role="alert">{t('home.error')}</p>
                <Button variant="outline" onClick={() => void results.refetch()}>
                  {t('home.retry')}
                </Button>
              </div>
            ) : !results.data?.length ? (
              <p
                role="status"
                className="flex min-h-20 items-center border-y text-muted-foreground"
              >
                {t('living.empty')}
              </p>
            ) : (
              <ul className="max-h-[min(44dvh,22rem)] divide-y overflow-y-auto overscroll-contain border-y">
                {results.data.map((hit) => (
                  <li key={hit.kind + hit.id + hit.name} className="flex items-center gap-2 py-1">
                    {hit.image_id ? (
                      <AuthImage
                        imageId={hit.image_id}
                        alt=""
                        className="size-10 shrink-0 rounded object-cover"
                      />
                    ) : (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t('living.' + hit.kind)}
                      </span>
                    )}
                    <Link
                      className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1 py-2 hover:underline"
                      href={path(hit) as Route}
                    >
                      <span
                        className="line-clamp-2 font-medium [overflow-wrap:anywhere]"
                        title={hit.name}
                      >
                        {hit.name}
                      </span>
                      {(hit.context || hit.kind === 'item') && (
                        <span className="text-sm break-words text-muted-foreground">
                          {hit.context || t('living.missingPlace')}
                        </span>
                      )}
                      {hit.quantity != null && (
                        <span className="tabular-nums">
                          {t('living.stockNow', {
                            n: fmt.number(hit.available ?? hit.quantity),
                            unit: hit.unit,
                          })}
                          {hit.available !== hit.quantity &&
                            ' / ' + fmt.number(hit.quantity) + ' ' + hit.unit}
                        </span>
                      )}
                    </Link>
                    {hit.kind === 'item' && (
                      <Button
                        variant="outline"
                        className="h-auto min-h-11 max-w-[38%] px-2 whitespace-normal sm:px-4"
                        onClick={() => choose(hit.id)}
                      >
                        {t('living.quick')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Link
              className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
              href={url}
            >
              {t('living.seeItems')}
            </Link>
          </div>
        )
      )}
    </div>
  )
}
