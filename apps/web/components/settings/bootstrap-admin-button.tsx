'use client'

import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { ConfirmAction } from '@/components/settings/confirm-action'
import { Button } from '@/components/ui/button'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useBootstrapAdmin, useBootstrapAdminStatus, useMe } from '@/lib/hooks/use-profile'

/**
 * 站台沒有任何管理員時（舊資料庫，或開放註冊模式下的第一個帳號）才出現的提示。
 *
 * 第一個帳號現在會自動成為管理員，所以一般站台永遠看不到它：只有伺服器回報
 * `GET /auth/bootstrap-admin` → `{ available: true }` 才顯示。讀不到（舊版伺服器沒有這個端點）視為不可用。
 */
export function BootstrapAdminNotice({ className }: { className?: string }) {
  const t = useTranslations('settings.bootstrap')
  const cancel = useTranslations('settings')
  const describe = useApiErrorMessage()
  const me = useMe()
  const bootstrap = useBootstrapAdmin()
  const status = useBootstrapAdminStatus(me.data?.is_admin === false)

  if (me.data?.is_admin !== false || status.data?.available !== true) return null

  const confirm = async () => {
    try {
      await bootstrap.mutateAsync()
      toast.success(t('success'))
    } catch (error) {
      toast.error(describe(error, t('failed')))
      void status.refetch()
    }
  }

  return (
    <div role="status" className={className}>
      <p className="text-sm">{t('prompt')}</p>
      <ConfirmAction
        destructive={false}
        trigger={
          <Button size="sm" variant="outline" className="mt-2" disabled={bootstrap.isPending}>
            {t('confirm')}
          </Button>
        }
        title={t('confirmTitle')}
        body={t('confirmBody')}
        confirmLabel={t('confirm')}
        cancelLabel={cancel('cancel')}
        onConfirm={() => void confirm()}
      />
    </div>
  )
}
