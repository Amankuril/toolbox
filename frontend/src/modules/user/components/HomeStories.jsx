import { ArrowRight, MessageSquareQuote } from 'lucide-react'
import { Link } from 'react-router'
import { formatNumber } from '@/core/lib/format'
import { BlogCard } from '../blog/BlogCard'
import { useMediaViewer } from './reviewHelpers'
import { MediaViewer, ReviewCard } from './reviewKit'
import { SectionHeading } from './ProductCard'
import { Stars } from './Stars'
import { StoreReviewButton } from './StoreReviewDialog'

const viewAll = (to, label) => (
  <Link to={to} className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-primary hover:underline">
    {label} <ArrowRight className="size-4" />
  </Link>
)

/** Home page: the admin's picked customer reviews, the overall rating and a way to add your own. */
export function ReviewsSection({ title, subtitle, reviews = [], summary }) {
  const viewer = useMediaViewer()
  return (
    <section className="mx-auto mt-16 max-w-7xl px-4 sm:px-6" aria-labelledby="home-reviews">
      <SectionHeading title={<span id="home-reviews">{title || 'What our customers say'}</span>} subtitle={subtitle} action={reviews.length > 0 && viewAll('/reviews', 'All reviews')} />
      <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        <div className="flex flex-col justify-between gap-5 rounded-md bg-secondary p-6 text-secondary-fg">
          {summary?.count ? (
            <div>
              <p className="code text-xs text-accent">Customer rating</p>
              <p className="mt-2 font-display text-5xl font-semibold tabular">
                {summary.average.toFixed(1)}
                <span className="text-xl text-secondary-fg/50"> / 5</span>
              </p>
              <Stars value={summary.average} size={18} className="mt-2" />
              <p className="mt-3 text-sm text-secondary-fg/70">
                From {formatNumber(summary.count)} review{summary.count === 1 ? '' : 's'}
                {summary.withMedia > 0 && `, ${formatNumber(summary.withMedia)} with photos or videos`}
              </p>
            </div>
          ) : (
            <div>
              <MessageSquareQuote className="size-8 text-accent" strokeWidth={1.6} />
              <p className="mt-3 font-display text-xl font-semibold">Bought from us?</p>
              <p className="mt-1 text-sm text-secondary-fg/70">Tell other farmers and workshops how it went. Photos and videos welcome.</p>
            </div>
          )}
          <StoreReviewButton variant="accent" className="w-full" />
        </div>
        {reviews.length > 0 ? (
          <ul className="-mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
            {reviews.map((r) => (
              <li key={r._id} className="w-[85%] shrink-0 snap-start sm:w-[calc(50%-8px)] xl:w-[calc(33.333%-11px)]">
                <ReviewCard review={r} onOpenMedia={viewer.open} clamp />
              </li>
            ))}
          </ul>
        ) : (
          <div className="grid place-items-center rounded-md border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            Reviews from customers will appear here.
          </div>
        )}
      </div>
      <MediaViewer {...viewer.props} />
    </section>
  )
}

/** Home page: the newest articles. */
export function BlogSection({ title, subtitle, posts = [] }) {
  if (!posts.length) return null
  return (
    <section className="mx-auto mt-16 max-w-7xl px-4 sm:px-6">
      <SectionHeading title={title || 'From the blog'} subtitle={subtitle} action={viewAll('/blog', 'All articles')} />
      <div className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
        {posts.slice(0, 3).map((p) => (
          <BlogCard key={p._id} post={p} />
        ))}
      </div>
    </section>
  )
}
