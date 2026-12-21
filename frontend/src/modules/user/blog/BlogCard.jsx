import { Link } from 'react-router'
import { cn } from '@/core/lib/cn'
import { formatDate } from '@/core/lib/format'

/** An article in a grid: cover, topic, headline, summary, date and reading time. `lead` makes it the big first card. */
export function BlogCard({ post, lead = false, className }) {
  return (
    <article className={cn('group flex flex-col', lead && 'md:col-span-2 md:grid md:grid-cols-2 md:gap-8', className)}>
      <Link to={`/blog/${post.slug}`} className="block overflow-hidden rounded-md bg-slate-100" tabIndex={-1} aria-hidden>
        {post.cover ? (
          <img
            src={post.cover.url}
            alt=""
            loading="lazy"
            className="aspect-[16/9] w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="grid aspect-[16/9] place-items-center bg-secondary font-display text-2xl font-semibold text-secondary-fg/40">{post.category ?? 'Blog'}</div>
        )}
      </Link>
      <div className={cn('flex flex-1 flex-col pt-4', lead && 'md:justify-center md:pt-0')}>
        {post.category && <p className="eyebrow">{post.category}</p>}
        <h3 className={cn('mt-1.5 font-semibold leading-snug tracking-tight text-slate-900', lead ? 'text-2xl sm:text-[1.75rem]' : 'text-lg')}>
          <Link to={`/blog/${post.slug}`} className="hover:text-primary">
            {post.title}
          </Link>
        </h3>
        {post.excerpt && <p className={cn('mt-2 text-[0.9375rem] leading-relaxed text-slate-600', lead ? 'line-clamp-4' : 'line-clamp-3')}>{post.excerpt}</p>}
        <p className="mt-auto pt-3 text-xs text-slate-500">
          <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time> · {post.readingMinutes} min read
        </p>
      </div>
    </article>
  )
}
