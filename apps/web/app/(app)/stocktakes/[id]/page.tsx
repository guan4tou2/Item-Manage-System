'use client'

import { useParams } from 'next/navigation'

import { StocktakeRun } from '@/components/stocktakes/stocktake-run'

export default function StocktakeRunPage() {
  const { id } = useParams<{ id: string }>()
  return <StocktakeRun id={id} />
}
