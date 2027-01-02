'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { BlockEmpty, BlockError, BlockLoading } from '@/components/common/block-state'
import { EditableOnly } from '@/components/common/editable-only'
import { ConfirmAction } from '@/components/settings/confirm-action'
import { TextField } from '@/components/settings/form-field'
import { SettingsSection } from '@/components/settings/settings-page-shell'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  createCustomField,
  createItemTemplate,
  createItemType,
  deleteCustomField,
  deleteItemTemplate,
  deleteItemType,
  listCustomFields,
  listItemTemplates,
  listItemTypes,
  updateItemTemplate,
  type CustomFieldCreate,
  type ItemTemplatePayload,
  type ItemTemplateRead,
} from '@/lib/api/customization'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken } from '@/lib/auth/use-auth'

type FieldType = CustomFieldCreate['field_type']

const FIELD_TYPES: FieldType[] = ['text', 'number', 'date', 'bool']

function fieldTypeLabel(t: ReturnType<typeof useTranslations>, type: string) {
  if (type === 'text' || type === 'number' || type === 'date' || type === 'bool') {
    return t(`settings.customization.fieldTypes.${type}`)
  }
  return type
}

function templateSummary(t: ReturnType<typeof useTranslations>, payload: ItemTemplatePayload) {
  const itemName = typeof payload.name === 'string' && payload.name.trim() ? payload.name : null
  const quantity =
    typeof payload.quantity === 'number' || typeof payload.quantity === 'string'
      ? String(payload.quantity)
      : null

  if (itemName && quantity !== null) {
    return t('settings.customization.templateSummaryNameQty', { name: itemName, quantity })
  }
  if (itemName) return itemName

  const keys = Object.keys(payload)
  if (keys.length === 0) return t('settings.customization.emptyPayload')
  return keys.slice(0, 3).join(', ')
}

function cloneTemplatePayload(payload: ItemTemplatePayload) {
  return JSON.parse(JSON.stringify(payload)) as ItemTemplatePayload
}

export function CustomizationPanel() {
  const t = useTranslations()
  const fieldError = useTranslations('errors.field')
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const [missing, setMissing] = useState<{ type?: boolean; field?: boolean; template?: boolean }>({})
  const queryClient = useQueryClient()

  const [typeName, setTypeName] = useState('')
  const [fieldName, setFieldName] = useState('')
  const [fieldType, setFieldType] = useState<FieldType>('text')
  const [templateName, setTemplateName] = useState('')
  const [templateItemName, setTemplateItemName] = useState('')
  const [templateQuantity, setTemplateQuantity] = useState('')
  const [templateNotes, setTemplateNotes] = useState('')
  const [templateCustomValues, setTemplateCustomValues] = useState<Record<string, string | boolean>>({})
  const [editingTemplateId, setEditingTemplateId] = useState<number | null>(null)

  const itemTypes = useQuery({
    queryKey: ['customization', 'item-types'],
    queryFn: () => listItemTypes(token),
    enabled: token !== null,
  })
  const customFields = useQuery({
    queryKey: ['customization', 'custom-fields'],
    queryFn: () => listCustomFields(token),
    enabled: token !== null,
  })
  const templates = useQuery({
    queryKey: ['customization', 'item-templates'],
    queryFn: () => listItemTemplates(token),
    enabled: token !== null,
  })

  const invalidateCustomization = () => {
    queryClient.invalidateQueries({ queryKey: ['customization'] })
  }

  const createType = useMutation({
    mutationFn: () =>
      createItemType(
        {
          name: typeName.trim(),
          icon: null,
        },
        token,
      ),
    onSuccess: () => {
      setTypeName('')
      invalidateCustomization()
      toast.success(t('settings.customization.toast.saved'))
    },
    onError: (error) => toast.error(describe(error, t('settings.customization.toast.saveFailed'))),
  })

  const createField = useMutation({
    mutationFn: () =>
      createCustomField(
        {
          name: fieldName.trim(),
          field_type: fieldType,
        },
        token,
      ),
    onSuccess: () => {
      setFieldName('')
      setFieldType('text')
      invalidateCustomization()
      toast.success(t('settings.customization.toast.saved'))
    },
    onError: (error) => toast.error(describe(error, t('settings.customization.toast.saveFailed'))),
  })

  const buildTemplatePayload = () => {
    const payload: ItemTemplatePayload = {}
    if (templateItemName.trim()) payload.name = templateItemName.trim()
    if (templateQuantity.trim()) payload.quantity = Number(templateQuantity)
    if (templateNotes.trim()) payload.notes = templateNotes.trim()
    const customValues: Record<string, unknown> = {}
    for (const field of customFields.data ?? []) {
      const key = String(field.id)
      const raw = templateCustomValues[key]
      if (raw === undefined) continue

      if (field.field_type === 'bool') {
        if (raw === true) customValues[key] = true
        continue
      }

      if (typeof raw !== 'string' || raw.trim() === '') continue

      if (field.field_type === 'number') {
        const numberValue = Number(raw)
        if (!Number.isNaN(numberValue)) customValues[key] = numberValue
        continue
      }

      customValues[key] = raw.trim()
    }
    if (Object.keys(customValues).length > 0) {
      payload.custom_values = customValues
    }
    return payload
  }

  const resetTemplateForm = () => {
    setTemplateName('')
    setTemplateItemName('')
    setTemplateQuantity('')
    setTemplateNotes('')
    setTemplateCustomValues({})
    setEditingTemplateId(null)
  }

  const createTemplate = useMutation({
    mutationFn: () => {
      return createItemTemplate({ name: templateName.trim(), payload: buildTemplatePayload() }, token)
    },
    onSuccess: () => {
      resetTemplateForm()
      invalidateCustomization()
      toast.success(t('settings.customization.toast.saved'))
    },
    onError: (error) => toast.error(describe(error, t('settings.customization.toast.saveFailed'))),
  })
  const updateTemplate = useMutation({
    mutationFn: (id: number) =>
      updateItemTemplate(
        id,
        { name: templateName.trim(), payload: buildTemplatePayload() },
        token,
      ),
    onSuccess: () => {
      resetTemplateForm()
      invalidateCustomization()
      toast.success(t('settings.customization.toast.saved'))
    },
    onError: (error) => toast.error(describe(error, t('settings.customization.toast.saveFailed'))),
  })

  const removeType = useMutation({
    mutationFn: (row: { id: number; name: string }) => deleteItemType(row.id, token),
    onSuccess: (_, row) => {
      invalidateCustomization()
      toast.success(t('settings.customization.toast.deleted', { name: row.name }))
    },
    onError: (error) => toast.error(describe(error, t('settings.customization.toast.deleteFailed'))),
  })
  const removeField = useMutation({
    mutationFn: (row: { id: number; name: string }) => deleteCustomField(row.id, token),
    onSuccess: (_, row) => {
      invalidateCustomization()
      toast.success(t('settings.customization.toast.deleted', { name: row.name }))
    },
    onError: (error) => toast.error(describe(error, t('settings.customization.toast.deleteFailed'))),
  })
  const removeTemplate = useMutation({
    mutationFn: (row: { id: number; name: string }) => deleteItemTemplate(row.id, token),
    onSuccess: (_, row) => {
      invalidateCustomization()
      toast.success(t('settings.customization.toast.deleted', { name: row.name }))
    },
    onError: (error) => toast.error(describe(error, t('settings.customization.toast.deleteFailed'))),
  })
  const duplicateTemplate = useMutation({
    mutationFn: (template: ItemTemplateRead) =>
      createItemTemplate(
        {
          name: t('settings.customization.templateCopyName', { name: template.name }),
          payload: cloneTemplatePayload(template.payload),
        },
        token,
      ),
    onSuccess: () => {
      invalidateCustomization()
      toast.success(t('settings.customization.toast.saved'))
    },
    onError: (error) => toast.error(describe(error, t('settings.customization.toast.saveFailed'))),
  })

  const queries = [itemTypes, customFields, templates]
  const isLoading = queries.some((query) => query.isPending)
  const failed = queries.filter((query) => query.isError)

  const updateTemplateCustomValue = (key: string, value: string) => {
    setTemplateCustomValues((current) => ({
      ...current,
      [key]: value,
    }))
  }

  const startEditingTemplate = (template: ItemTemplateRead) => {
    const payload = template.payload
    const customValues =
      payload.custom_values && typeof payload.custom_values === 'object'
        ? (payload.custom_values as Record<string, unknown>)
        : {}
    const nextCustomValues: Record<string, string | boolean> = {}

    for (const [key, value] of Object.entries(customValues)) {
      if (typeof value === 'boolean') {
        if (value) nextCustomValues[key] = true
        continue
      }
      if (value !== null && value !== undefined) {
        nextCustomValues[key] = String(value)
      }
    }

    setEditingTemplateId(template.id)
    setTemplateName(template.name)
    setTemplateItemName(typeof payload.name === 'string' ? payload.name : '')
    setTemplateQuantity(
      typeof payload.quantity === 'number' || typeof payload.quantity === 'string'
        ? String(payload.quantity)
        : '',
    )
    setTemplateNotes(typeof payload.notes === 'string' ? payload.notes : '')
    setTemplateCustomValues(nextCustomValues)
  }

  /** 送出時才檢查必填，按鈕不因空白停用；缺了就把焦點帶回欄位。 */
  const submit = (key: 'type' | 'field' | 'template', value: string, inputId: string, run: () => void) => {
    if (!value.trim()) {
      setMissing((current) => ({ ...current, [key]: true }))
      document.getElementById(inputId)?.focus()
      return
    }
    run()
  }

  if (failed.length > 0) {
    return (
      <BlockError
        message={t('settings.customization.loadFailed')}
        onRetry={() => failed.forEach((query) => void query.refetch())}
        retrying={failed.some((query) => query.isFetching)}
      />
    )
  }
  if (isLoading) return <BlockLoading rows={6} />

  const deleteButton = (
    row: { id: number; name: string },
    kind: 'Type' | 'Field' | 'Template',
    run: (row: { id: number; name: string }) => void,
  ) => (
    <ConfirmAction
      trigger={
        <Button type="button" variant="ghost" size="sm" aria-label={t(`settings.customization.delete${kind}`, { name: row.name })}>
          {t('settings.customization.delete')}
        </Button>
      }
      title={t(`settings.customization.delete${kind}Title`, { name: row.name })}
      body={t(`settings.customization.delete${kind}Body`)}
      confirmLabel={t('settings.customization.delete')}
      cancelLabel={t('settings.cancel')}
      onConfirm={() => run(row)}
    />
  )
  const listClass = 'max-w-xl divide-y border-y text-sm'
  const rowClass = 'flex items-center justify-between gap-3 py-2'
  const inlineForm = 'flex max-w-md flex-wrap items-start gap-2'

  return (
    <>
      <SettingsSection id="customization-types-title" title={t('settings.customization.typesTitle')}>
        <EditableOnly>
          <form method="post"
            noValidate
            className={inlineForm}
            onSubmit={(event) => {
              event.preventDefault()
              submit('type', typeName, 'item-type-name', () => createType.mutate())
            }}
          >
            <div className="min-w-0 flex-1">
              <TextField
                id="item-type-name"
                label={t('settings.customization.typeNameLabel')}
                maxLength={100}
                value={typeName}
                error={missing.type ? fieldError('missing') : null}
                onChange={(event) => {
                  setTypeName(event.target.value)
                  setMissing((current) => ({ ...current, type: false }))
                }}
              />
            </div>
            <Button type="submit" variant="outline" className="mt-[1.625rem]" disabled={createType.isPending} aria-busy={createType.isPending}>
              {t('settings.customization.createType')}
            </Button>
          </form>
        </EditableOnly>
        {(itemTypes.data ?? []).length === 0 ? (
          <BlockEmpty>{t('settings.customization.emptyTypes')}</BlockEmpty>
        ) : (
          <ul role="list" className={listClass}>
            {itemTypes.data?.map((type) => (
              <li key={type.id} className={rowClass}>
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{type.name}</span>
                <EditableOnly>{deleteButton(type, 'Type', removeType.mutate)}</EditableOnly>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>

      <SettingsSection id="customization-fields-title" title={t('settings.customization.fieldsTitle')}>
        <EditableOnly>
          <form method="post"
            noValidate
            className={inlineForm}
            onSubmit={(event) => {
              event.preventDefault()
              submit('field', fieldName, 'custom-field-name', () => createField.mutate())
            }}
          >
            <div className="min-w-0 flex-1">
              <TextField
                id="custom-field-name"
                label={t('settings.customization.fieldNameLabel')}
                maxLength={100}
                value={fieldName}
                error={missing.field ? fieldError('missing') : null}
                onChange={(event) => {
                  setFieldName(event.target.value)
                  setMissing((current) => ({ ...current, field: false }))
                }}
              />
            </div>
            <div className="grid w-32 gap-2">
              <Label id="custom-field-type-label">{t('settings.customization.fieldTypeLabel')}</Label>
              <Select value={fieldType} onValueChange={(value) => setFieldType(value as FieldType)}>
                <SelectTrigger aria-labelledby="custom-field-type-label">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FIELD_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {fieldTypeLabel(t, type)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" variant="outline" className="mt-[1.625rem]" disabled={createField.isPending} aria-busy={createField.isPending}>
              {t('settings.customization.createField')}
            </Button>
          </form>
        </EditableOnly>
        {(customFields.data ?? []).length === 0 ? (
          <BlockEmpty>{t('settings.customization.emptyFields')}</BlockEmpty>
        ) : (
          <ul role="list" className={listClass}>
            {customFields.data?.map((field) => (
              <li key={field.id} className={rowClass}>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-medium">{field.name}</span>
                  <span className="text-muted-foreground"> · {fieldTypeLabel(t, field.field_type)}</span>
                </span>
                <EditableOnly>{deleteButton(field, 'Field', removeField.mutate)}</EditableOnly>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>

      <SettingsSection
        id="customization-templates-title"
        title={t('settings.customization.templatesTitle')}
        description={t('settings.customization.templatesDescription')}
      >
        {(templates.data ?? []).length === 0 ? (
          <BlockEmpty>{t('settings.customization.emptyTemplates')}</BlockEmpty>
        ) : (
          <ul role="list" className={listClass}>
            {templates.data?.map((template) => (
              <li key={template.id} className={rowClass}>
                <div className="min-w-0">
                  <p className="font-medium [overflow-wrap:anywhere]">{template.name}</p>
                  <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {templateSummary(t, template.payload)}
                  </p>
                </div>
                <EditableOnly>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        startEditingTemplate(template)
                        document.getElementById('template-name')?.focus()
                      }}
                      aria-label={t('settings.customization.editTemplate', { name: template.name })}
                    >
                      {t('settings.customization.edit')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => duplicateTemplate.mutate(template)}
                      disabled={duplicateTemplate.isPending}
                      aria-label={t('settings.customization.duplicateTemplate', { name: template.name })}
                    >
                      {t('settings.customization.duplicate')}
                    </Button>
                    {deleteButton(template, 'Template', removeTemplate.mutate)}
                  </div>
                </EditableOnly>
              </li>
            ))}
          </ul>
        )}

        <EditableOnly>
          <form method="post"
            noValidate
            aria-labelledby="template-form-title"
            className="max-w-md space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              submit('template', templateName, 'template-name', () =>
                editingTemplateId === null ? createTemplate.mutate() : updateTemplate.mutate(editingTemplateId),
              )
            }}
          >
            <h3 id="template-form-title" className="text-sm font-semibold">
              {editingTemplateId === null
                ? t('settings.customization.newTemplate')
                : t('settings.customization.editingTemplate')}
            </h3>
            <TextField
              id="template-name"
              label={t('settings.customization.templateNameLabel')}
              maxLength={100}
              value={templateName}
              error={missing.template ? fieldError('missing') : null}
              onChange={(event) => {
                setTemplateName(event.target.value)
                setMissing((current) => ({ ...current, template: false }))
              }}
            />
            <TextField
              id="template-item-name"
              label={t('settings.customization.templateItemNameLabel')}
              value={templateItemName}
              onChange={(event) => setTemplateItemName(event.target.value)}
            />
            <TextField
              id="template-quantity"
              type="number"
              inputMode="numeric"
              min={0}
              className="w-28"
              label={t('settings.customization.templateQuantityLabel')}
              value={templateQuantity}
              onChange={(event) => setTemplateQuantity(event.target.value)}
            />
            <div className="grid gap-2">
              <Label htmlFor="template-notes">{t('settings.customization.templateNotesLabel')}</Label>
              <Textarea
                id="template-notes"
                rows={2}
                value={templateNotes}
                onChange={(event) => setTemplateNotes(event.target.value)}
              />
            </div>
            {(customFields.data ?? []).length > 0 ? (
              <fieldset className="space-y-3">
                <legend className="text-sm font-medium">{t('settings.customization.templateCustomValuesTitle')}</legend>
                {customFields.data?.map((field) => {
                  const key = String(field.id)
                  const fieldId = `template-custom-field-${field.id}`

                  if (field.field_type === 'bool') {
                    return (
                      <div key={field.id} className="flex min-h-11 items-center gap-2">
                        <Checkbox
                          id={fieldId}
                          checked={templateCustomValues[key] === true}
                          onCheckedChange={(checked) => {
                            setTemplateCustomValues((current) => {
                              const next = { ...current }
                              if (checked === true) next[key] = true
                              else delete next[key]
                              return next
                            })
                          }}
                        />
                        <Label htmlFor={fieldId} className="font-normal">
                          {field.name}
                        </Label>
                      </div>
                    )
                  }

                  const inputType =
                    field.field_type === 'number' ? 'number' : field.field_type === 'date' ? 'date' : 'text'

                  return (
                    <div key={field.id} className="grid gap-2">
                      <Label htmlFor={fieldId}>{field.name}</Label>
                      <Input
                        id={fieldId}
                        type={inputType}
                        value={String(templateCustomValues[key] ?? '')}
                        onInput={(event) => {
                          updateTemplateCustomValue(key, event.currentTarget.value)
                        }}
                        onChange={(event) => {
                          updateTemplateCustomValue(key, event.target.value)
                        }}
                      />
                    </div>
                  )
                })}
              </fieldset>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                disabled={createTemplate.isPending || updateTemplate.isPending}
                aria-busy={createTemplate.isPending || updateTemplate.isPending}
              >
                {editingTemplateId === null
                  ? t('settings.customization.createTemplate')
                  : t('settings.customization.updateTemplate')}
              </Button>
              {editingTemplateId !== null ? (
                <Button type="button" variant="ghost" onClick={resetTemplateForm}>
                  {t('settings.customization.cancelTemplateEdit')}
                </Button>
              ) : null}
            </div>
          </form>
        </EditableOnly>
      </SettingsSection>
    </>
  )
}
