import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Camera, MessageSquareQuote } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { cn } from '@/core/lib/cn'
import { formatNumber } from '@/core/lib/format'
import { useBranding } from '@/core/settings/usePublicSettings'
import { EmptyState, Skeleton } from '@/ui/Card'
import { Pagination } from '@/ui/DataTable'
import { storeApi, storeKeys } from '../api'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { useMediaViewer } from '../components/reviewHelpers'
import { MediaViewer, ReviewCard } from '../components/reviewKit'
import { Stars } from '../components/Stars'
import { StoreReviewButton } from '../components/StoreReviewDialog'

const SORTS = [
  ['recent', 'Most recent'],
  ['highest', 'Highest rated'],
  ['lowest', 'Lowest rated'],
]
const KINDS = [
  ['', 'All reviews'],
  ['store', 'About the store'],
  ['product', 'About products'],
]

/** /reviews: every published review (store and product), with the overall rating and photo/video filter. */
export default function ReviewsPage() {
  const { siteName } = useBranding()
  const location = useLocation()
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState('recent')
  const [kind, setKind] = useState('')
  const [rating, setRating] = useState(null)
  const [withMedia, setWithMedia] = useState(false)
  const viewer = useMediaViewer()
  const params = { page, limit: 12, sort, ...(kind ? { kind } : {}), ...(rating ? { rating } : {}), ...(withMedia ? { withMedia: true } : {}) }
  const { data, isLoading } = useQuery({ queryKey: storeKeys.reviewFeed(params), queryFn: () => storeApi.reviewFeed(params), placeholderData: keepPreviousData })
  const { data: summary } = useQuery({ queryKey: storeKeys.reviewSummary, queryFn: storeApi.reviewSummary, staleTime: 5 * 60_000 })
  const reset = (fn) => (...args) => {
    fn(...args)
    setPage(1)
  }

  // Back from sign-in with #write-review: bring the button into view.
  useEffect(() => {
    if (location.hash === '#write-review') document.getElementById('write-review')?.scrollIntoView({ block: 'center' })
  }, [location.hash])

  const breakdown = summary?.breakdown ?? [0, 0, 0, 0, 0]
  const max = Math.max(1, ...breakdown)
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <title>{`Customer reviews | ${siteName}`}</title>
      <meta
        name="description"
        content={
          summary?.count
            ? `Rated ${summary.average}/5 by ${summary.count} customers. Real reviews with photos and videos from buyers of tools, machinery and spare parts on ${siteName}.`
            : `Real reviews with photos and videos from customers of ${siteName}.`
        }
      />
      <Breadcrumbs items={[{ label: 'Customer reviews' }]} />

      <header className="mt-6 grid gap-8 border-b-2 border-slate-900 pb-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-end">
        <div>
          <p className="eyebrow">Real customers, real orders</p>
          <h1 className="mt-1 font-display text-4xl leading-[1.05] font-semibold tracking-tight text-slate-900 sm:text-5xl">What customers say about {siteName}</h1>
          <p className="mt-3 max-w-2xl text-[1.0625rem] leading-relaxed text-slate-600">
            Reviews of the store and of the products people bought, many with photos and videos. Every review is checked by our team before it appears.
          </p>
          <div id="write-review" className="mt-5">
            <StoreReviewButton />
          </div>
        </div>
        {summary?.count > 0 && (
          <div className="flex gap-6 rounded-md bg-secondary p-6 text-secondary-fg">
            <div className="shrink-0">
              <p className="font-display text-5xl font-semibold tabular">{summary.average.toFixed(1)}</p>
              <Stars value={summary.average} size={16} className="mt-1" />
              <p className="mt-2 text-xs text-secondary-fg/70">{formatNumber(summary.count)} reviews</p>
            </div>
            <ul className="flex flex-1 flex-col justify-center gap-1.5">
              {[5, 4, 3, 2, 1].map((n) => (
                <li key={n}>
                  <button
                    type="button"
                    onClick={reset(() => setRating(rating === n ? null : n))}
                    aria-pressed={rating === n}
                    className={cn('flex w-full items-center gap-2 text-xs', rating && rating !== n && 'opacity-50')}
                  >
                    <span className="w-3 tabular">{n}</span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-white/15">
                      <span className="block h-full rounded-full bg-accent" style={{ width: `${(breakdown[n - 1] / max) * 100}%` }} />
                    </span>
                    <span className="w-8 text-right tabular text-secondary-fg/70">{breakdown[n - 1]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </header>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {KINDS.map(([value, label]) => (
            <button
              key={value || 'all'}
              type="button"
              aria-pressed={kind === value}
              onClick={reset(() => setKind(value))}
              className={cn(
                'inline-flex h-9 items-center rounded-full border px-4 text-sm font-medium',
                kind === value ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 text-slate-700 hover:border-slate-900',
              )}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={withMedia}
            onClick={reset(() => setWithMedia((v) => !v))}
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-sm font-medium',
              withMedia ? 'border-primary bg-primary-soft text-primary' : 'border-slate-300 text-slate-700 hover:border-slate-900',
            )}
          >
            <Camera className="size-4" /> With photos &amp; videos
          </button>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Sort
          <select value={sort} onChange={(e) => reset(setSort)(e.target.value)} className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold">
            {SORTS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-6">
        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-56" />
            ))}
          </div>
        ) : data?.items.length ? (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map((r) => (
              <li key={r._id}>
                <ReviewCard review={r} onOpenMedia={viewer.open} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={MessageSquareQuote}
            title={rating || withMedia || kind ? 'No reviews match' : 'No reviews yet'}
            description={rating || withMedia || kind ? 'Try a different filter.' : 'Be the first to tell others how it went.'}
          />
        )}
      </div>
      <Pagination meta={data?.meta} onPageChange={setPage} className="mt-6 px-0" />
      <MediaViewer {...viewer.props} />
    </div>
  )
}
