import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Newspaper } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { cn } from '@/core/lib/cn'
import { fillTemplate } from '@/core/seo/templates'
import { useBranding, usePublicSettings } from '@/core/settings/usePublicSettings'
import { EmptyState, Skeleton } from '@/ui/Card'
import { Pagination } from '@/ui/DataTable'
import { SearchField } from '@/ui/SearchField'
import { storeApi, storeKeys } from '../api'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { BlogCard } from './BlogCard'

const PAGE_SIZE = 12

/** /blog: every published article, newest first (featured lead), filtered by topic or search. */
export default function BlogIndexPage() {
  const [params, setParams] = useSearchParams()
  const { siteName } = useBranding()
  const { data: settings } = usePublicSettings()
  const category = params.get('category') ?? ''
  const q = params.get('q') ?? ''
  const page = Number(params.get('page')) || 1
  const query = { page, limit: PAGE_SIZE, ...(category ? { category } : {}), ...(q ? { q } : {}) }
  const { data, isLoading } = useQuery({ queryKey: storeKeys.blog(query), queryFn: () => storeApi.blog(query), placeholderData: keepPreviousData })
  const { data: categories = [] } = useQuery({ queryKey: storeKeys.blogCategories, queryFn: storeApi.blogCategories, staleTime: 5 * 60_000 })

  const set = (next) => {
    const merged = { category, q, ...next }
    setParams(Object.fromEntries(Object.entries(merged).filter(([, v]) => v)), { replace: false })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const posts = data?.items ?? []
  const filtered = Boolean(category || q)
  const leadFirst = page === 1 && !filtered && posts.length > 2
  const topic = categories.find((c) => c.slug === category)
  const seo = settings?.seo?.blog
  const title = topic ? `${topic.name} | ${siteName} blog` : fillTemplate(seo?.title, { site: siteName }) || `Blog | ${siteName}`
  const description = fillTemplate(seo?.description, { site: siteName }) || `Buying guides, how-tos and news from ${siteName}.`

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <title>{title}</title>
      <meta name="description" content={description} />
      {filtered && <meta name="robots" content="noindex, follow" />}

      <Breadcrumbs items={[{ label: 'Blog', to: '/blog' }, ...(topic ? [{ label: topic.name }] : [])]} />
      <header className="mt-6 flex flex-col gap-6 border-b-2 border-slate-900 pb-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <p className="eyebrow">{siteName} blog</p>
          <h1 className="mt-1 font-display text-4xl leading-[1.05] font-semibold tracking-tight text-slate-900 sm:text-5xl">{topic ? topic.name : 'Guides, tips and news'}</h1>
          <p className="mt-3 text-[1.0625rem] leading-relaxed text-slate-600">{description}</p>
        </div>
        <SearchField value={q} onChange={(v) => set({ q: v, page: '' })} placeholder="Search articles" className="w-full md:w-72" />
      </header>

      {categories.length > 0 && (
        <nav aria-label="Topics" className="scrollbar-none -mx-4 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <ul className="flex gap-2 whitespace-nowrap">
            {[{ slug: '', name: 'All articles' }, ...categories].map((c) => (
              <li key={c.slug || 'all'}>
                <button
                  type="button"
                  onClick={() => set({ category: c.slug, page: '' })}
                  aria-pressed={category === c.slug}
                  className={cn(
                    'inline-flex h-9 items-center rounded-full border px-4 text-sm font-medium',
                    category === c.slug ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 text-slate-700 hover:border-slate-900',
                  )}
                >
                  {c.name}
                  {c.count ? <span className="ml-1.5 text-xs opacity-60 tabular">{c.count}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <div className="mt-8">
        {isLoading ? (
          <div className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="aspect-[4/3] w-full" />
            ))}
          </div>
        ) : posts.length ? (
          <div className="grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {posts.map((p, i) => (
              <BlogCard key={p._id} post={p} lead={leadFirst && i === 0} className={leadFirst && i === 0 ? 'sm:col-span-2 lg:col-span-3' : undefined} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Newspaper}
            title={filtered ? 'No articles match' : 'No articles yet'}
            description={filtered ? 'Try another topic or search term.' : 'Buying guides and tips are on their way.'}
          />
        )}
      </div>
      <Pagination meta={data?.meta} onPageChange={(p) => set({ page: p > 1 ? String(p) : '' })} className="mt-8 px-0" />
    </div>
  )
}
