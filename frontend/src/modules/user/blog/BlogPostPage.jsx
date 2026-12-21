import { useQuery } from '@tanstack/react-query'
import { Newspaper } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { formatDate } from '@/core/lib/format'
import { useBranding } from '@/core/settings/usePublicSettings'
import { ShareButton } from '@/modules/shared/share'
import { WhatsAppIcon, whatsappLink } from '@/modules/shared/whatsapp'
import { Button } from '@/ui/Button'
import { EmptyState, Skeleton } from '@/ui/Card'
import { storeApi, storeKeys } from '../api'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { ProductRail, SectionHeading } from '../components/ProductCard'
import { ArticleBlock } from './ArticleBlock'
import { BlogCard } from './BlogCard'

/** /blog/:slug: an article, with the products it mentions and more to read. */
export default function BlogPostPage() {
  const { slug } = useParams()
  const { siteName } = useBranding()
  const { data: post, isLoading, error } = useQuery({ queryKey: storeKeys.blogPost(slug), queryFn: () => storeApi.blogPost(slug), retry: false })

  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-10">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="aspect-[16/9] w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }
  if (error || !post) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <title>{`Article not found | ${siteName}`}</title>
        <meta name="robots" content="noindex" />
        <EmptyState
          icon={Newspaper}
          title="Article not found"
          description="It may have been moved or taken down."
          action={
            <Button asChild variant="outline">
              <Link to="/blog">All articles</Link>
            </Button>
          }
        />
      </div>
    )
  }

  const url = `${window.location.origin}/blog/${post.slug}`
  const shareText = `${post.title} — ${siteName}`
  return (
    <div className="pb-6">
      <title>{`${post.seo?.title || post.title} | ${siteName}`}</title>
      <meta name="description" content={post.seo?.description || post.excerpt} />

      <article>
        <header className="mx-auto max-w-3xl px-4 pt-6 sm:px-6">
          <Breadcrumbs items={[{ label: 'Blog', to: '/blog' }, ...(post.category ? [{ label: post.category, to: `/blog?category=${post.categorySlug}` }] : []), { label: post.title }]} />
          {post.category && (
            <Link to={`/blog?category=${post.categorySlug}`} className="eyebrow mt-8 inline-block hover:text-primary">
              {post.category}
            </Link>
          )}
          <h1 className="mt-2 font-display text-[2.1rem] leading-[1.08] font-semibold tracking-tight text-balance text-slate-900 sm:text-5xl">{post.title}</h1>
          {post.excerpt && <p className="mt-4 text-lg leading-relaxed text-slate-600 sm:text-xl">{post.excerpt}</p>}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-y border-slate-200 py-4">
            <p className="text-sm text-slate-600">
              {post.authorName && <span className="font-semibold text-slate-900">{post.authorName} · </span>}
              <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time> · {post.readingMinutes} min read
            </p>
            <div className="flex items-center gap-2">
              <Button asChild size="sm" variant="outline" className="text-[#128c4b]">
                <a href={whatsappLink('', `${shareText}\n${url}`)} target="_blank" rel="noopener noreferrer">
                  <WhatsAppIcon /> Share
                </a>
              </Button>
              <ShareButton item={{ title: post.title, text: shareText, url, image: post.cover?.url }} size="sm" iconOnly variant="ghost" />
            </div>
          </div>
        </header>

        {post.cover && (
          <div className="mx-auto mt-8 max-w-5xl px-4 sm:px-6">
            <img src={post.cover.url} alt={post.cover.alt} className="aspect-[16/9] w-full rounded-md bg-slate-100 object-cover" fetchPriority="high" />
          </div>
        )}

        <div className="mx-auto mt-10 flex max-w-3xl flex-col gap-8 px-4 sm:px-6">
          {post.blocks.map((b, i) => (
            <ArticleBlock key={i} block={b} title={post.title} />
          ))}
        </div>

        {post.tags?.length > 0 && (
          <div className="mx-auto mt-10 max-w-3xl px-4 sm:px-6">
            <ul className="flex flex-wrap gap-2 border-t border-slate-200 pt-6" aria-label="Tags">
              {post.tags.map((t) => (
                <li key={t}>
                  <Link to={`/blog?q=${encodeURIComponent(t)}`} className="inline-flex h-8 items-center rounded-full bg-slate-100 px-3 text-sm text-slate-700 hover:bg-slate-200">
                    #{t}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </article>

      {post.products?.length > 0 && <ProductRail className="mt-16" title="Products in this article" products={post.products} />}

      {post.related?.length > 0 && (
        <section className="mx-auto mt-16 max-w-7xl px-4 sm:px-6">
          <SectionHeading
            title="Keep reading"
            action={
              <Link to="/blog" className="text-sm font-semibold text-primary hover:underline">
                All articles
              </Link>
            }
          />
          <div className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {post.related.map((p) => (
              <BlogCard key={p._id} post={p} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
