import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, ImageOff, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { errorMessage } from '@/core/api/errors'
import { useSearchParamsState } from '@/core/hooks/useSearchParamsState'
import { formatDate, formatNumber } from '@/core/lib/format'
import { Badge } from '@/ui/Badge'
import { Button } from '@/ui/Button'
import { Card } from '@/ui/Card'
import { FilterTabs } from '@/ui/Controls'
import { DataTable, Pagination, pageSize } from '@/ui/DataTable'
import { ConfirmDialog } from '@/ui/Dialog'
import { PageHeader } from '@/ui/PageHeader'
import { RowActions } from '@/ui/RowActions'
import { SearchField } from '@/ui/SearchField'
import { useAdminAccess } from '../access'
import { BLOG_ROOT, blogApi } from '../api'

const TABS = [
  { value: '', label: 'All' },
  { value: 'published', label: 'Published' },
  { value: 'draft', label: 'Drafts' },
]

/** /admin/blog: every article, newest edit first. */
export default function BlogPostsPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const canEdit = useAdminAccess().can('content', 'manage')
  const [filters, setFilters] = useSearchParamsState()
  const [deleting, setDeleting] = useState(null)
  const params = { page: Number(filters.page ?? 1), limit: pageSize(filters.limit), status: filters.status || undefined, q: filters.q || undefined }
  const { data, isLoading } = useQuery({ queryKey: [...BLOG_ROOT, 'list', params], queryFn: () => blogApi.list(params), placeholderData: keepPreviousData })

  const update = useMutation({
    mutationFn: ({ id, body }) => blogApi.update(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: BLOG_ROOT }),
    onError: (err) => toast.error(errorMessage(err)),
  })
  const remove = useMutation({
    mutationFn: (id) => blogApi.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BLOG_ROOT })
      toast.success('Article deleted')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  return (
    <>
      <PageHeader
        title="Blog"
        description="Buying guides, how-tos and news. Articles help shoppers decide and bring visitors in from Google."
        actions={
          <>
            <Button asChild variant="outline">
              <a href="/blog" target="_blank" rel="noopener noreferrer">
                <ExternalLink /> View blog
              </a>
            </Button>
            {canEdit && (
              <Button asChild>
                <Link to="/admin/blog/new">
                  <Plus /> New article
                </Link>
              </Button>
            )}
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-2">
          <FilterTabs value={filters.status ?? ''} onChange={(status) => setFilters({ status, page: undefined })} options={TABS} />
          <SearchField value={filters.q ?? ''} onChange={(q) => setFilters({ q, page: undefined })} placeholder="Search titles" className="mb-2 w-full sm:w-64" />
        </div>
        <DataTable
          loading={isLoading}
          rows={data?.items ?? []}
          onRowClick={(p) => navigate(`/admin/blog/${p._id}`)}
          empty={{
            title: params.q || params.status ? 'No articles match' : 'No articles yet',
            description: 'Write a buying guide or a how-to. Published articles appear on the home page and at /blog.',
            action: canEdit && !params.q && (
              <Button asChild>
                <Link to="/admin/blog/new">
                  <Plus /> Write the first article
                </Link>
              </Button>
            ),
          }}
          columns={[
            {
              key: 'title',
              header: 'Article',
              cell: (p) => (
                <div className="flex max-w-xl items-center gap-3">
                  <span className="grid aspect-[16/10] w-20 shrink-0 place-items-center overflow-hidden rounded bg-slate-100">
                    {p.cover ? <img src={p.cover.url} alt="" loading="lazy" className="size-full object-cover" /> : <ImageOff className="size-4 text-slate-400" />}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      {p.featured && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-500" aria-label="Featured" />}
                      <span className="line-clamp-1 font-semibold text-slate-900">{p.title}</span>
                    </span>
                    <span className="line-clamp-1 text-xs text-slate-500">
                      {[p.category, p.tags.length ? p.tags.join(', ') : null, `${p.readingMinutes} min read`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </div>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              cell: (p) =>
                p.status === 'published' ? (
                  <Badge tone={new Date(p.publishedAt) > new Date() ? 'info' : 'success'} dot>
                    {new Date(p.publishedAt) > new Date() ? 'Scheduled' : 'Published'}
                  </Badge>
                ) : (
                  <Badge dot>Draft</Badge>
                ),
            },
            {
              key: 'date',
              header: 'Date',
              cell: (p) => (
                <span className="text-sm whitespace-nowrap text-slate-600">{p.publishedAt ? formatDate(p.publishedAt) : `Edited ${formatDate(p.updatedAt)}`}</span>
              ),
            },
            { key: 'views', header: 'Views', className: 'text-right', cell: (p) => <span className="tabular text-sm">{formatNumber(p.views)}</span> },
            {
              key: 'actions',
              header: '',
              className: 'w-px',
              cell: (p) => (
                <div onClick={(e) => e.stopPropagation()}>
                  <RowActions
                    items={[
                      { label: canEdit ? 'Edit' : 'Open', icon: Pencil, onSelect: () => navigate(`/admin/blog/${p._id}`) },
                      p.status === 'published' && { label: 'View on site', icon: ExternalLink, onSelect: () => window.open(`/blog/${p.slug}`, '_blank', 'noopener') },
                      canEdit && {
                        label: p.featured ? 'Remove from featured' : 'Feature on blog',
                        icon: Star,
                        onSelect: () => update.mutate({ id: p._id, body: { featured: !p.featured } }),
                      },
                      canEdit && 'separator',
                      canEdit && { label: 'Delete', icon: Trash2, danger: true, onSelect: () => setDeleting(p) },
                    ]}
                  />
                </div>
              ),
            },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(page) => setFilters({ page })} onLimitChange={(limit) => setFilters({ limit })} />
      </Card>
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.title ?? ''}”?`}
        description="The article and its web address stop working. Photos stay in the media library. This cannot be undone."
        confirmLabel="Delete article"
        onConfirm={() => remove.mutateAsync(deleting._id)}
      />
    </>
  )
}
