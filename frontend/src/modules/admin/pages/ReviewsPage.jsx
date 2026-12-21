import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, Check, Eye, EyeOff, Play, Sparkles, Star } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { errorMessage } from '@/core/api/errors'
import { useSearchParamsState } from '@/core/hooks/useSearchParamsState'
import { formatDateTime, formatPhone } from '@/core/lib/format'
import { Stars } from '@/modules/user/components/Stars'
import { Badge } from '@/ui/Badge'
import { Thumb } from '@/ui/Brand'
import { Button } from '@/ui/Button'
import { Card } from '@/ui/Card'
import { FilterTabs, SegmentedControl, Tooltip } from '@/ui/Controls'
import { DataTable, Pagination, pageSize } from '@/ui/DataTable'
import { Select } from '@/ui/Field'
import { PageHeader } from '@/ui/PageHeader'
import { ReasonDialog } from '@/ui/ReasonDialog'
import { VideoPreview } from '@/ui/VideoPreview'
import { adminApi } from '../api'

const KINDS = {
  product: {
    list: adminApi.reviews,
    moderate: adminApi.moderateReview,
    tabs: [
      { value: '', label: 'All' },
      { value: 'published', label: 'Published' },
      { value: 'hidden', label: 'Hidden' },
    ],
    empty: { title: 'No product reviews yet', description: 'Customers can review a product once their order is delivered.' },
  },
  store: {
    list: adminApi.storeReviews,
    moderate: adminApi.moderateStoreReview,
    tabs: [
      { value: 'pending', label: 'To approve' },
      { value: 'published', label: 'Published' },
      { value: 'hidden', label: 'Hidden' },
      { value: '', label: 'All' },
    ],
    empty: { title: 'Nothing here', description: 'Signed-in customers can review the store from the Reviews page. New ones wait here for approval.' },
  },
}
const STATUS = {
  published: { label: 'Published', tone: 'success' },
  hidden: { label: 'Hidden', tone: 'danger' },
  pending: { label: 'To approve', tone: 'warning' },
}

/**
 * Product reviews (verified purchases, live at once; hide the bad ones) and store reviews (about the shop
 * in general; approved here first). Featured ones of either kind lead the home page's reviews section.
 */
export default function ReviewsPage() {
  const qc = useQueryClient()
  const [filters, setFilters] = useSearchParamsState()
  const kind = filters.kind === 'store' ? 'store' : 'product'
  const cfg = KINDS[kind]
  const status = filters.status ?? (kind === 'store' ? 'pending' : '')
  const params = {
    page: Number(filters.page ?? 1),
    limit: pageSize(filters.limit),
    status: status || undefined,
    rating: filters.rating || undefined,
    featured: filters.featured === 'true' ? true : undefined,
  }
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'reviews', kind, params], queryFn: () => cfg.list(params), placeholderData: keepPreviousData })
  // The store tab shows how many wait for approval wherever you are.
  const { data: pendingStore } = useQuery({
    queryKey: ['admin', 'reviews', 'store', { status: 'pending', limit: 1 }],
    queryFn: () => adminApi.storeReviews({ status: 'pending', limit: 1 }),
  })
  const waiting = pendingStore?.meta?.counts?.pending ?? 0

  const moderate = useMutation({
    mutationFn: ({ id, ...body }) => cfg.moderate(id, body),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['admin', 'reviews'] })
      if (v.featured !== undefined) toast.success(v.featured ? 'Featured on the home page' : 'Removed from the home page')
      else toast.success(v.status === 'hidden' ? 'Review hidden from the store' : 'Review published')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  return (
    <>
      <PageHeader
        title="Reviews"
        description="What customers say about products and about the store. Star the best ones to show them on the home page."
        actions={
          <Button asChild variant="outline">
            <a href="/reviews" target="_blank" rel="noopener noreferrer">
              <Eye /> View reviews page
            </a>
          </Button>
        }
      />
      <SegmentedControl
        className="mb-4"
        value={kind}
        onChange={(k) => setFilters({ kind: k === 'store' ? 'store' : undefined, status: undefined, page: undefined, rating: undefined, featured: undefined })}
        options={[
          { value: 'product', label: 'Product reviews' },
          { value: 'store', label: waiting ? `Store reviews · ${waiting} to approve` : 'Store reviews' },
        ]}
      />
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-2">
          <FilterTabs value={status} onChange={(s) => setFilters({ status: s, page: undefined })} options={cfg.tabs} counts={kind === 'store' ? data?.meta?.counts : undefined} />
          <div className="mb-2 flex flex-wrap gap-2">
            <Select value={filters.featured ?? ''} onChange={(e) => setFilters({ featured: e.target.value || undefined, page: undefined })} className="w-auto" aria-label="Featured">
              <option value="">Featured or not</option>
              <option value="true">Featured only</option>
            </Select>
            <Select value={filters.rating ?? ''} onChange={(e) => setFilters({ rating: e.target.value, page: undefined })} className="w-auto" aria-label="Rating">
              <option value="">All ratings</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} star{n === 1 ? '' : 's'}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <DataTable
          loading={isLoading}
          rows={data?.items ?? []}
          empty={cfg.empty}
          columns={[
            kind === 'product' && {
              key: 'product',
              header: 'Product',
              cell: (r) =>
                r.product ? (
                  <div className="flex max-w-64 items-center gap-3">
                    <Thumb src={r.product.image?.url} className="size-10 shrink-0 rounded-sm" />
                    <Link to={`/p/${r.product.slug}`} target="_blank" className="line-clamp-2 font-semibold text-slate-900 hover:underline">
                      {r.product.name}
                    </Link>
                  </div>
                ) : (
                  '—'
                ),
            },
            { key: 'review', header: 'Review', cell: (r) => <ReviewCell review={r} /> },
            {
              key: 'customer',
              header: 'Customer',
              cell: (r) => (
                <div className="text-sm">
                  <p className="font-medium text-slate-900">{r.user?.name ?? '—'}</p>
                  <p className="text-xs text-slate-500">{formatPhone(r.user?.phone)}</p>
                  {r.city && <p className="text-xs text-slate-500">{r.city}</p>}
                  {kind === 'store' && r.verified && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <BadgeCheck className="size-3.5" /> Has bought here
                    </p>
                  )}
                </div>
              ),
            },
            { key: 'date', header: 'Posted', cell: (r) => <span className="text-sm whitespace-nowrap text-slate-600">{formatDateTime(r.createdAt)}</span> },
            {
              key: 'status',
              header: 'Status',
              cell: (r) => (
                <div className="flex flex-col items-start gap-1">
                  <Badge tone={STATUS[r.status]?.tone} dot>
                    {STATUS[r.status]?.label ?? r.status}
                  </Badge>
                  {r.featured && (
                    <Badge tone="accent">
                      <Sparkles className="size-3" /> Featured
                    </Badge>
                  )}
                </div>
              ),
            },
            {
              key: 'actions',
              header: '',
              className: 'w-px text-right',
              cell: (r) => (
                <div className="flex items-center justify-end gap-1">
                  {r.status === 'published' && (
                    <Tooltip content={r.featured ? 'Remove from the home page' : 'Feature on the home page'}>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={r.featured ? 'Remove from the home page' : 'Feature on the home page'}
                        aria-pressed={r.featured}
                        onClick={() => moderate.mutate({ id: r._id, featured: !r.featured })}
                      >
                        <Star className={r.featured ? 'fill-amber-400 text-amber-500' : 'text-slate-400'} />
                      </Button>
                    </Tooltip>
                  )}
                  {r.status !== 'published' && (
                    <Button size="sm" variant={r.status === 'pending' ? 'primary' : 'outline'} onClick={() => moderate.mutate({ id: r._id, status: 'published' })}>
                      {r.status === 'pending' ? <Check /> : <Eye />} {r.status === 'pending' ? 'Approve' : 'Publish'}
                    </Button>
                  )}
                  {r.status !== 'hidden' && (
                    <ReasonDialog
                      title="Hide this review?"
                      description={
                        kind === 'product'
                          ? 'It disappears from the product page and stops counting towards the rating.'
                          : 'It stays off the reviews page and the home page. The customer can still see and edit it.'
                      }
                      label="Reason (kept for your records)"
                      required={false}
                      confirmLabel="Hide review"
                      onSubmit={(note) => moderate.mutateAsync({ id: r._id, status: 'hidden', note: note || undefined })}
                      trigger={
                        <Button size="sm" variant="ghost" className="text-red-700 hover:bg-red-50">
                          <EyeOff /> Hide
                        </Button>
                      }
                    />
                  )}
                </div>
              ),
            },
          ].filter(Boolean)}
        />
        <Pagination meta={data?.meta} onPageChange={(page) => setFilters({ page })} onLimitChange={(limit) => setFilters({ limit })} />
      </Card>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
        <Star className="size-3.5" /> Starred reviews lead the home page&apos;s reviews section; the rest follow, newest first. An edited store review comes back here for approval.
      </p>
    </>
  )
}

function ReviewCell({ review: r }) {
  return (
    <div className="flex max-w-md flex-col gap-1">
      <span className="flex items-center gap-2">
        <Stars value={r.rating} size={14} />
        {r.title && <span className="font-semibold text-slate-900">{r.title}</span>}
      </span>
      {r.body && <span className="line-clamp-3 text-sm text-slate-600">{r.body}</span>}
      {(r.images?.length > 0 || r.videos?.length > 0) && (
        <span className="flex flex-wrap gap-1.5 pt-1">
          {r.images?.map((img) => (
            <a key={img.url} href={img.url} target="_blank" rel="noreferrer" className="block size-12 overflow-hidden rounded border border-slate-200">
              <img src={img.url} alt="" loading="lazy" className="size-full object-cover" />
            </a>
          ))}
          {r.videos?.map((v) => (
            <a
              key={v.url ?? v.embedUrl}
              href={v.url ?? v.embedUrl}
              target="_blank"
              rel="noreferrer"
              className="relative block size-12 overflow-hidden rounded border border-slate-200 bg-slate-900"
              aria-label="Watch video"
            >
              <VideoPreview video={v} className="pointer-events-none size-full" />
              <span className="absolute inset-0 grid place-items-center text-white">
                <Play className="size-4 fill-current" />
              </span>
            </a>
          ))}
        </span>
      )}
      {r.status === 'hidden' && r.moderation?.note && <span className="text-xs text-red-700">Hidden: {r.moderation.note}</span>}
    </div>
  )
}
