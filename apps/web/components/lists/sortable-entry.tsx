"use client"

import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

import { ListEntryRow, type ListEntryRowProps } from "@/components/lists/list-entry-row"

/** 可拖曳排序的一列；`li` 本身就是排序節點，清單裡不再多包一層 `div`。 */
export function SortableEntry(props: Omit<ListEntryRowProps, "dragHandleProps" | "style">) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.entry.id,
    disabled: props.readOnly,
  })

  return (
    <ListEntryRow
      {...props}
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, ...(isDragging && { zIndex: 1, position: "relative" as const }) }}
      dragHandleProps={props.readOnly ? undefined : { ...attributes, ...listeners }}
    />
  )
}
